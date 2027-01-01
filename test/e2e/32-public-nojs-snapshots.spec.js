/**
 * Desktop-only visual coverage for public surfaces that promise useful content without JS.
 * The app's tree detail is intentionally absent: it has no dedicated no-JS page.
 */

const { test, expect } = require("@playwright/test");

const businessIndex = require("../../data/business-slugs.json");

// The same business 31-location-page-snapshots.spec.js snapshots with JavaScript on.
const EXAMPLE_PUB = businessIndex.entries.find((e) => e.key === "pubs" && e.address && e.lat != null);
// A pub whose history card carries its sources (the card and the Sources section at the page bottom are generated, not booted).
const ROYAL_PUB = businessIndex.entries.find((e) => e.key === "pubs" && e.royal && e.royal.sources && e.royal.sources.length && e.lat != null);
const SNAPSHOTS = [
  { name: "homepage", path: "/", ready: "main" },
  { name: "ledger-index", path: "/reports/", ready: ".report-list" },
  { name: "ledger-edition", path: "/reports/epping-forest-ledger-2026-10-03.html", ready: "#businesses" },
  { name: "nearby-food", path: "/nearby/food/", ready: "#inspectorTitle" },
  { name: "nearby-pubs", path: "/nearby/pubs/", ready: "#inspectorTitle" },
  { name: "nearby-index", path: "/nearby", ready: "#inspectorTitle" },
  { name: "town-nearby-page", path: "/places/loughton/nearby/", ready: "#inspectorTitle" },
  // The town category page (/places/<town>/<category>/): the app page with a real list for a visitor with no script.
  // The bare app shell (app.html) has no content of its own: without JavaScript it says so and points at the places list.
  { name: "app-shell", path: "/settings", ready: "#inspector a[href='/places/']" },
  { name: "town-category-page", path: "/places/loughton/pubs/", ready: "#inspectorTitle" },
  { name: "location-page", path: `/find/${EXAMPLE_PUB.slug}/`, ready: "#inspectorTitle" },
  { name: "plaque-page", path: "/plaques/ken-campbell/", ready: "#inspectorBody .sources-block" },
  // If both fixtures resolve to the same URL, one image proves that exact page.
  // The generic case additionally checks royal history's generated Sources.
  ...(EXAMPLE_PUB.slug === ROYAL_PUB.slug ? [] : [{ name: "location-page-pub-history", path: `/find/${ROYAL_PUB.slug}/`, ready: "#inspectorBody .sources-block" }]),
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
      if (snapshot.name === "location-page" && EXAMPLE_PUB.slug === ROYAL_PUB.slug) {
        await expect(page.locator("#inspectorBody .sources-block")).toBeVisible();
      }
      if (snapshot.name === "app-shell") expect(await page.locator(snapshot.ready).evaluate((link) => link.parentElement.innerText)).toContain("needs JavaScript to show the map");
      if (snapshot.name === "town-category-page") {
        // Prove the page is the Loughton pubs list, not just an app shell with a title: the heading, the way back
        // in the header corner, and a real first card.
        await expect(page.locator("#inspectorTitle")).toHaveText("Pubs in Loughton");
        await expect(page.getByRole("link", { name: "Back to Loughton" })).toBeVisible();
        await expect(page.locator("#inspectorBody .nearby-category-results")).toHaveAttribute("aria-label", "Pubs, nearest the centre first");
    await expect(page.locator("#inspectorBody .nearby-category-results h2")).toHaveCount(0);
        await expect(page.locator("#inspectorBody .nearest-item").first().locator(".nearest-name")).not.toBeEmpty();
      }
      await expect(page).toHaveScreenshot(`${snapshot.name}-nojs.png`, { fullPage: true });
    } finally {
      await context.close();
    }
  });
}

test("the town Nearby page (/places/loughton/nearby/) is a real page without JavaScript: town heading, tab strip and a list of places", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false, viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  try {
    await page.goto("/places/loughton/nearby/");
    await expect(page.locator("#inspectorTitle")).toHaveText("Places in Loughton");
    await expect(page).toHaveTitle(/^Places in Loughton/);
    await expect(page.locator("#inspectorBody .town-tabs [aria-current=page]")).toHaveText("Nearby");
    await expect(page.locator("#inspectorBody .nearest-item").first().locator(".nearest-name")).not.toBeEmpty();
    expect(await page.locator("#inspectorBody .nearest-item").count()).toBeGreaterThan(5);
  } finally {
    await context.close();
  }
});

test("without JavaScript the app shell does not claim the veteran trees are shown", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false, viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  try {
    await page.goto("/settings");
    await expect(page.locator("#inspector a[href='/places/']")).toBeVisible();
    await expect(page.getByText("All veteran trees are shown")).toBeHidden();
  } finally {
    await context.close();
  }
});

test("the app shell shows its placeholder rather than an empty panel when start-up fails part way", async ({ page }) => {
  // Without tracker.js, boot() throws before anything else has drawn into the panel.
  await page.route("**/js/tracker.js*", (route) => route.abort());
  await page.goto("/settings");
  await expect(page.getByText("All veteran trees are shown")).toBeVisible();
});
