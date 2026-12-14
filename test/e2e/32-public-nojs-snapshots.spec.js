/**
 * Desktop-only visual coverage for public surfaces that promise useful content without JS.
 * The app's tree detail is intentionally absent: it has no dedicated no-JS page.
 */

const { test, expect } = require("@playwright/test");

const businessIndex = require("../../data/business-slugs.json");

// The same business 31-location-page-snapshots.spec.js snapshots with JavaScript on.
const EXAMPLE_PUB = businessIndex.entries.find((e) => e.key === "pubs" && e.address && e.lat != null);
const SNAPSHOTS = [
  { name: "homepage", path: "/", ready: "main" },
  { name: "ledger-index", path: "/reports/", ready: ".report-list" },
  { name: "ledger-edition", path: "/reports/epping-forest-ledger-2026-10-03.html", ready: "#businesses" },
  { name: "nearby-food", path: "/nearby/food/", ready: "#inspectorTitle" },
  { name: "nearby-pubs", path: "/nearby/pubs/", ready: "#inspectorTitle" },
  { name: "nearby-index", path: "/nearby", ready: "#inspectorTitle" },
  // The town category page (/towns/<town>/<category>/): the app page with a real list for a visitor with no script.
  { name: "town-category-page", path: "/towns/loughton/pubs/", ready: "#inspectorTitle" },
  // The town's walks page (/towns/<town>/walks/): walk cards with no coins, for a visitor with no script.
  { name: "town-walks-page", path: "/towns/loughton/walks/", ready: "#inspectorTitle" },
  { name: "location-page", path: `/find/${EXAMPLE_PUB.slug}/`, ready: "#inspectorTitle" },
];

for (const snapshot of SNAPSHOTS) {
  test(`snapshot: ${snapshot.name} without JavaScript`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({
      baseURL,
      javaScriptEnabled: false,
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    try {
      await page.goto(snapshot.path);
      await expect(page.locator(snapshot.ready)).toBeVisible();
      if (snapshot.name === "town-category-page") {
        // Prove the page is the Loughton pubs list, not just an app shell with a title: the heading, the way back
        // above it, and a real first card.
        await expect(page.locator("#inspectorTitle")).toHaveText("Pubs in Loughton");
        await expect(page.locator(".inspector-title-section .town-crumb")).toContainText("Loughton");
        await expect(page.locator("#inspectorBody .nearby-category-results h3")).toHaveText("Pubs, nearest the centre first");
        await expect(page.locator("#inspectorBody .nearest-item").first().locator(".nearest-name")).not.toBeEmpty();
      }
      if (snapshot.name === "town-walks-page") {
        // The title is the town's name, as the booted town header reads it.
        await expect(page.locator("#inspectorTitle")).toHaveText("Loughton");
        await expect(page.locator("#inspectorBody .walk-card, #inspectorBody .nearby-walks li").first()).toBeVisible();
        await expect(page.locator("#inspectorBody")).toContainText("Loughton pub crawl");
        await expect(page.locator("#inspectorBody")).not.toContainText(/\bcoins?\b/i);
      }
      await expect(page).toHaveScreenshot(`${snapshot.name}-nojs.png`, { fullPage: true });
    } finally {
      await context.close();
    }
  });
}
