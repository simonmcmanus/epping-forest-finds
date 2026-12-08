/**
 * Responsive visual coverage for the public surfaces and crawlable Nearby landings.
 * The no-JS snapshots (32-public-nojs-snapshots.spec.js) cover only pages whose no-JS render differs:
 * the terms and contribute pages are static either way, and a tree selection has no dedicated no-JS
 * page because its detail panel is app-only.
 */

const path = require("node:path");
const { test, expect } = require("@playwright/test");

// beforeAll rewrites generated pages on disk; keep this file in one worker so no other worker
// reads a page mid-rewrite (the config is otherwise fullyParallel).
test.describe.configure({ mode: "default" });
const { generate: generateReportsIndex } = require("../../scripts/generate-reports-index.js");
const { generate: generateCategoryPages } = require("../../scripts/generate-find-pages.js");
const { setup, settleMapIconsAndDraw } = require("./helpers");

const REPO_ROOT = path.join(__dirname, "..", "..");
const REPORTS_DIR = path.join(REPO_ROOT, "reports");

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

const PUBLIC_SNAPSHOTS = [
  { name: "homepage", path: "/", ready: "main", prepare: pinLedgerPreview, settled: expectLedgerPreviewSettled },
  { name: "ledger-index", path: "/reports/", ready: ".report-list" },
  { name: "ledger-edition", path: "/reports/epping-forest-ledger-2026-10-03.html", ready: "#businesses" },
  { name: "terms", path: "/terms.html", ready: "h1" },
  { name: "contribute", path: "/contribute", ready: "h1" },
];

const CATEGORY_SNAPSHOTS = [
  { name: "nearby-food", path: "/nearby/food/" },
  { name: "nearby-pubs", path: "/nearby/pubs/" },
];

test.beforeAll(() => {
  // These are build output, so CI's e2e job does not have them unless the generator runs here.
  generateReportsIndex(REPORTS_DIR);
  generateCategoryPages(REPO_ROOT);
});

async function settlePublicPage(page) {
  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready;
    for (let y = 0; y <= document.documentElement.scrollHeight; y += innerHeight) {
      window.scrollTo(0, y);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }
  });
  await expect.poll(() => page.locator("img").evaluateAll(images => images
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
