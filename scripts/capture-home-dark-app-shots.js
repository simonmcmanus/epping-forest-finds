#!/usr/bin/env node
// Captures the dark-theme app screenshots used on the homepage "What's with the tree tags?" section.
// Usage: start the app (`npm run dev`), then `node scripts/capture-home-dark-app-shots.js [baseURL]`.
// Writes assets/home/app-{search,nearby-route,tree-age}-dark.* at 440x956 CSS px, 3x (1320x2868).
const path = require("path");
const { chromium } = require("playwright");

const base = process.argv[2] || process.env.PLAYWRIGHT_BASE_URL || "http://localhost:8080";
const out = (name) => path.join(__dirname, "..", "assets", "home", name);

// Where the reader stands in each capture (the light shots were taken at similar spots on the Forest).
const NEAR_OAKS = { latitude: 51.6515, longitude: 0.0527, accuracy: 10 };
const TREE_AGE_USER = { latitude: 51.6475, longitude: 0.0505, accuracy: 10 };

async function open(browser, geolocation, url) {
  const context = await browser.newContext({
    viewport: { width: 440, height: 956 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
    geolocation, permissions: ["geolocation"], reducedMotion: "reduce", colorScheme: "dark",
  });
  await context.route("**/www.googletagmanager.com/**", (r) => r.fulfill({ contentType: "text/javascript", body: "" }));
  await context.addInitScript(() => {
    localStorage.setItem("ff-theme", "dark");
    localStorage.setItem("forest-finds-onboarding-v1", "done");
    localStorage.setItem("ff-native-signin-card-v1", "1");
    localStorage.setItem("forest-finds-rail-collapsed-v2", "0");
    localStorage.setItem("ff-tree-adventure-seen-v1", "1");
    localStorage.setItem("ff-features-v1", JSON.stringify({ community: true }));
  });
  const page = await context.newPage();
  await page.goto(base + url);
  await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true && routerBooting === false, null, { timeout: 60000 });
  await page.waitForFunction(() => ["trees", "places", "paths", "roads", "environment", "forest"].every((k) => {
    const s = document.querySelector(`[data-load-step="${k}"]`);
    return s && (s.classList.contains("done") || s.classList.contains("error"));
  }), null, { timeout: 60000 });
  await page.evaluate(() => {
    for (const id of ["locationGate", "locationInviteBanner", "consentBanner", "compassCalibrationBanner", "adventureBanner"]) {
      const el = document.getElementById(id);
      if (el) el.hidden = true;
    }
  });
  return page;
}

async function settle(page) {
  await page.waitForFunction(() => {
    if (!state.selected || !canGuideToPlaces() || state.routingGraphReady) return true;
    ensureRoutingGraph();
    return false;
  }, null, { timeout: 60000 });
  await page.waitForTimeout(2500);
  await page.evaluate(async () => {
    stopViewportAnimation();
    draw();
    await Promise.all([...mapImageCache.values()].map((img) => img.complete ? 0 : new Promise((r) => { img.onload = img.onerror = r; })));
    draw();
  });
  await page.waitForTimeout(500);
}

(async () => {
  const browser = await chromium.launch();
  try {
    let page = await open(browser, NEAR_OAKS, "/nearby/search");
    await page.fill("#mapSearchInput", "440");
    await page.waitForSelector("#mapSearchResults >> text=Common Beech", { timeout: 60000 }).catch(async (e) => {
      await page.screenshot({ path: "/tmp/capture-debug.png" });
      throw e;
    });
    await settle(page);
    await page.screenshot({ path: out("app-search-dark.jpg"), type: "jpeg", quality: 82 });
    await page.context().close();

    page = await open(browser, NEAR_OAKS, "/nearby");
    await page.waitForSelector("text=English Oak");
    await settle(page);
    await page.screenshot({ path: out("app-nearby-route-dark.png"), type: "png" });
    await page.context().close();

    page = await open(browser, TREE_AGE_USER, "/nearby#tree=r490");
    await page.waitForFunction(() => state.selected?.type === "tree");
    await page.waitForSelector("#inspectorBody .tree-age-value");
    await settle(page);
    await page.screenshot({ path: out("app-tree-age-dark.png"), type: "png" });
    await page.context().close();
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
