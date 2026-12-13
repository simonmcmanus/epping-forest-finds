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
      await expect(page).toHaveScreenshot(`${snapshot.name}-nojs.png`, { fullPage: true });
    } finally {
      await context.close();
    }
  });
}
