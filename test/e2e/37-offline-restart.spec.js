// @ts-check
const { test, expect } = require("@playwright/test");

// This suite intentionally exercises the real service worker. The normal browser suite blocks
// workers so each test starts from the server, while this is the release-level check that proves a
// warm installation can restart with the network removed.
test.use({ serviceWorkers: "allow" });

test("a first visit downloads each map file once and keeps it for offline use", async ({ page, context }) => {
  await page.addInitScript(() => {
    localStorage.setItem("forest-finds-onboarding-v1", "done");
    localStorage.setItem("ff-cookie-consent", "granted");
  });
  // Counts full downloads over the network, by the page or the service worker. A page request the worker
  // answered is not one (the worker's own fetch for it is), and a bodyless 304 is the worker's background
  // sync revalidating the copy the page handed over, which is what it should do.
  const downloads = [];
  context.on("requestfinished", async (request) => {
    if (new URL(request.url()).pathname !== "/data/local-environment.geojson") return;
    const response = await request.response();
    if (response && response.status() === 200 && !response.fromServiceWorker()) downloads.push(request.serviceWorker() ? "worker" : "page");
  });

  await page.goto("/nearby");
  await page.waitForFunction(() => state.dataLoaded === true && state.environmentFeatures.length > 0, null, { timeout: 60_000 });
  await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 30_000 });
  // expect.poll, not waitForFunction: an async predicate returns a promise, which waitForFunction treats as truthy at once.
  await expect.poll(() => page.evaluate(async () => Boolean(await caches.match("/data/local-environment.geojson")))).toBe(true);
  // The worker's first sync runs once the hand-over has landed; wait for it to finish rather than
  // checking before it has had the chance to download anything.
  await page.evaluate(() => new Promise((resolve) => {
    navigator.serviceWorker.addEventListener("message", (event) => { if (event.data?.type === "DATA_SYNC_COMPLETE") resolve(); });
    navigator.serviceWorker.controller.postMessage({ type: "SYNC_DATA", requestId: "first-visit-test" });
  }));

  expect(downloads).toHaveLength(1);
});

test("a warmed app restarts from its cached shell and map data without a network", async ({ page, context }) => {
  await page.addInitScript(() => {
    localStorage.setItem("forest-finds-onboarding-v1", "done");
    localStorage.setItem("ff-cookie-consent", "granted");
  });

  await page.goto("/nearby");
  await page.waitForFunction(() => state.dataLoaded === true, null, { timeout: 60_000 });
  await page.waitForFunction(() => state.trees.length > 0, null, { timeout: 60_000 });
  await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 30_000 });

  // The first page may be the one that installed the worker and therefore was not controlled by
  // it. One online restart proves that the runtime requests themselves have been written to the
  // data cache before the offline restart below.
  await page.reload();
  await page.waitForFunction(() => state.dataLoaded === true && state.trees.length > 0, null, { timeout: 60_000 });
  // The guide photos are cached in the background; wait for all 21 to be in the cache before going offline.
  await expect.poll(() => page.evaluate(async () => {
    const keys = ["beech", "oak", "hornbeam", "holly", "wild-service", "field-maple", "ash"].flatMap((k) => [`${k}-bark`, `${k}-leaf`, `${k}-fruit`]);
    const hits = await Promise.all(keys.map((k) => caches.match(`/data/trees/guide/${k}.webp`)));
    return hits.filter(Boolean).length;
  }), { timeout: 60_000 }).toBe(21);

  // The badge pictures are cached the same way (first-check at its two smaller sizes; 384 px waits to be shown).
  await expect.poll(() => page.evaluate(async () => {
    const hits = await Promise.all([96, 192].map((n) => caches.match(`/data/icons/badges/first-check-${n}.png`)));
    return hits.filter(Boolean).length;
  }), { timeout: 60_000 }).toBe(2);

  await context.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => state.dataLoaded === true, null, { timeout: 30_000 });
  await page.waitForFunction(() => document.getElementById("loadingOverlay")?.hidden === true, null, { timeout: 30_000 });
  await expect(page.locator("#inspectorTitle")).toContainText("Epping Forest");
  // Titles are in the app's own font, not the phone's serif.
  expect(await page.evaluate(async () => {
    const { fontWeight } = getComputedStyle(document.getElementById("inspectorTitle"));
    await document.fonts.ready;
    const face = [...document.fonts].find((one) => one.family.replace(/"/g, "") === "Roboto Slab");
    return { face: face?.status, usable: document.fonts.check(`${fontWeight} 16px "Roboto Slab"`) };
  })).toEqual({ face: "loaded", usable: true });
  expect(await page.evaluate(() => state.trees.length)).toBeGreaterThan(0);
  // A badge picture still draws with no network.
  expect(await page.evaluate(() => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth);
    img.onerror = () => resolve(0);
    img.src = "/data/icons/badges/first-check-96.png";
  }))).toBeGreaterThan(0);
  // A 384 px badge never shown online is answered with a saved size.
  expect(await page.evaluate(() => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth);
    img.onerror = () => resolve(0);
    img.src = "/data/icons/badges/first-check-384.png";
  }))).toBeGreaterThan(0);

  // The identification guide is bundled in the shell, so a tree's card still draws with no network.
  await page.evaluate(() => showTreeDetails(state.trees.find((tree) => tree.latinName === "Fagus sylvatica"), null));
  await expect(page.locator("#inspectorBody .tree-guide > summary")).toBeVisible();
  await expect(page.locator("#inspectorBody .tree-guide > summary")).toContainText("How to identify");
  // Opened offline, the card's photos come from the cache.
  await page.locator("#inspectorBody .tree-guide > summary").click();
  const barkPhoto = page.locator("#inspectorBody .tree-guide .tree-guide-row-photo[data-photo='bark']");
  await expect(barkPhoto).toBeVisible();
  await expect.poll(() => barkPhoto.evaluate((img) => /** @type {HTMLImageElement} */ (img).naturalWidth)).toBeGreaterThan(0);
  // The Buds & fruit photo is cached with the others, so its row draws a real image offline too.
  const fruitPhoto = page.locator("#inspectorBody .tree-guide .tree-guide-row-photo[data-photo='fruit']");
  await expect(fruitPhoto).toBeVisible();
  await expect.poll(() => fruitPhoto.evaluate((img) => /** @type {HTMLImageElement} */ (img).naturalWidth)).toBeGreaterThan(0);
});

test("a warmed app restarts offline from a link carrying the developer ?tilt= switch", async ({ page, context }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 51.6538, longitude: 0.0400, accuracy: 10 });
  await page.addInitScript(() => {
    localStorage.setItem("forest-finds-onboarding-v1", "done");
    localStorage.setItem("ff-cookie-consent", "granted");
  });

  await page.goto("/nearby");
  await page.waitForFunction(() => state.dataLoaded === true && state.trees.length > 0, null, { timeout: 60_000 });
  await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 30_000 });
  await page.reload();
  await page.waitForFunction(() => state.dataLoaded === true && state.trees.length > 0, null, { timeout: 60_000 });

  // The query string must not stop the worker answering the navigation from its cached shell.
  await context.setOffline(true);
  await page.goto("/nearby?tilt=cap:50");
  await page.waitForFunction(() => state.dataLoaded === true, null, { timeout: 30_000 });
  await expect(page.locator("#inspectorTitle")).toContainText("Epping Forest");
  await page.waitForFunction(() => hasRealLocation(), null, { timeout: 30_000 });
  expect(await page.evaluate(() => {
    state.tiltBetaSmoothed = 85;
    state.tiltLimitBounceSeconds = null;
    return tiltRotateXDeg();
  }), "the switch is read from the cached shell's own query").toBeCloseTo(50, 3);
});

test("a warmed app cold-restarts offline at a town category page and lists the town's places from the cached towns.json", async ({ page, context }) => {
  await page.addInitScript(() => {
    localStorage.setItem("forest-finds-onboarding-v1", "done");
    localStorage.setItem("ff-cookie-consent", "granted");
  });
  const path = "/places/loughton/pubs/";

  await page.goto(path);
  await page.waitForFunction(() => state.dataLoaded === true && loadedTowns() && loadStepStatus.get("places") === "done", null, { timeout: 60_000 });
  await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 30_000 });
  // One online restart so the worker has the runtime requests (places, towns.json) in its data cache.
  await page.reload();
  await page.waitForFunction(() => state.dataLoaded === true && loadedTowns() && loadStepStatus.get("places") === "done", null, { timeout: 60_000 });
  await expect.poll(() => page.evaluate(async () => Boolean(await caches.match("/data/towns.json")))).toBe(true);
  const onlineNames = await page.evaluate(() => [...document.querySelectorAll("#inspectorBody .nearest-item .nearest-name")].map((el) => el.textContent.trim()));
  expect(onlineNames.length).toBeGreaterThan(3);

  await context.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => state.dataLoaded === true && Boolean(loadedTowns()), null, { timeout: 30_000 });
  await expect(page.locator("#inspectorTitle")).toHaveText("Pubs in Loughton");
  // A live, town-scoped list (rows are buttons, not the generated page's links), the same places as online.
  await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
  const offlineNames = await page.evaluate(() => [...document.querySelectorAll("#inspectorBody .nearest-item .nearest-name")].map((el) => el.textContent.trim()));
  expect([...offlineNames].sort()).toEqual([...onlineNames].sort());
  await expect(page.locator("#inspectorBody .town-tab.is-on")).toHaveText("Nearby");
});
