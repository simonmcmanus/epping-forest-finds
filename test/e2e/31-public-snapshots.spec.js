/**
 * Responsive visual coverage for the public surfaces and crawlable Nearby landings.
 * The no-JS snapshots (32-public-nojs-snapshots.spec.js) cover only pages whose no-JS render differs:
 * the terms and contribute pages are static either way, and a tree selection has no dedicated no-JS
 * page because its detail panel is app-only.
 */

const path = require("node:path");
const { test, expect } = require("@playwright/test");

const { setup, settleMapIconsAndDraw } = require("./helpers");

const FIXTURES_DIR = path.join(__dirname, "fixtures");
const LEDGER_FIXTURE_DATE = "10 January 2026";
const LEDGER_FIXTURE_EDITION = "/reports/epping-forest-ledger-2026-01-10.html";

// The homepage fills its Ledger preview from the latest real edition after first paint, so its height
// and content would change with every new edition (and race the fetch). Pin it to fixed fixture pages.
async function pinLedgerPreview(page) {
  await page.route("**/reports/", route => route.fulfill({
    contentType: "text/html",
    path: path.join(FIXTURES_DIR, "ledger-preview-index.html"),
  }));
  await page.route(`**${LEDGER_FIXTURE_EDITION}`, route => route.fulfill({
    contentType: "text/html",
    path: path.join(FIXTURES_DIR, "ledger-preview-edition.html"),
  }));
}

// The preview must be in its final state before the screenshot, never hidden or half-filled.
async function expectLedgerPreviewSettled(page) {
  const preview = page.locator("#ledgerLatest");
  await expect(preview).toBeVisible();
  await expect(preview.locator(".ledger-latest-date")).toHaveText(LEDGER_FIXTURE_DATE);
  await expect(preview.locator(".ledger-story")).toHaveCount(3);
}

const TOWNS = require("../../data/towns.json").towns;

// The town map only loads as it nears the screen: draw it before the full-page shot, so it cannot race.
async function expectHomepageSettled(page) {
  await expectLedgerPreviewSettled(page);
  await page.locator("[data-town-map]").scrollIntoViewIfNeeded();
  await expect(page.locator("[data-town-map] path.town-map-area")).toHaveCount(TOWNS.length);
}

const PUBLIC_SNAPSHOTS = [
  { name: "homepage", path: "/", ready: "main", prepare: pinLedgerPreview, settled: expectHomepageSettled },
  { name: "ledger-index", path: "/reports/", ready: ".report-list" },
  { name: "ledger-edition", path: "/reports/epping-forest-ledger-2026-10-03.html", ready: "#businesses" },
  { name: "terms", path: "/terms.html", ready: "h1" },
  { name: "contribute", path: "/contribute", ready: "h1" },
];

const CATEGORY_SNAPSHOTS = [
  { name: "nearby-food", path: "/nearby/food/" },
  { name: "nearby-pubs", path: "/nearby/pubs/" },
  { name: "town-hub-loughton", path: "/places/loughton/" },
];

async function settlePublicPage(page) {
  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready;
    for (let y = 0; y <= document.documentElement.scrollHeight; y += innerHeight) {
      window.scrollTo(0, y);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }
  });
  await expect.poll(() => page.locator("img").evaluateAll(images => images
    .filter(image => image.getClientRects().length > 0)
    .filter(image => !image.complete || image.naturalWidth === 0)
    .map(image => image.currentSrc || image.src)
  )).toEqual([]);
  await page.evaluate(() => window.scrollTo(0, 0));
}

for (const snapshot of PUBLIC_SNAPSHOTS) {
  test(`snapshot: ${snapshot.name}`, async ({ page }) => {
    await snapshot.prepare?.(page);
    await page.goto(snapshot.path);
    await expect(page.locator(snapshot.ready)).toBeVisible();
    await snapshot.settled?.(page);
    await settlePublicPage(page);
    await expect(page).toHaveScreenshot(`${snapshot.name}.png`, { fullPage: true });
  });
}

test("snapshot: homepage, dark colour scheme", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await pinLedgerPreview(page);
  await page.goto("/");
  await expectLedgerPreviewSettled(page);
  await settlePublicPage(page);
  await expect(page).toHaveScreenshot("homepage-dark.png", { fullPage: true });
});

for (const snapshot of CATEGORY_SNAPSHOTS) {
  test(`snapshot: ${snapshot.name}`, async ({ page }) => {
    await setup(page, snapshot.path);
    await expect(page.locator("#inspectorTitle")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot(`${snapshot.name}.png`, { fullPage: false });
  });
}

test("snapshot: public page shows the cookie banner on first visit", async ({ page }) => {
  // The config pre-grants consent for every other spec; this one starts undecided.
  await page.addInitScript(() => localStorage.removeItem("ff-cookie-consent"));
  await page.goto("/terms.html");
  await expect(page.getByRole("region", { name: "Cookie consent" })).toBeVisible();
  await settlePublicPage(page);
  await expect(page).toHaveScreenshot("public-cookie-banner-first-visit.png");
});
