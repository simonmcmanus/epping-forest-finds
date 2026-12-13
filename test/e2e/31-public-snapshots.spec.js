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

// The town pages (/towns/<slug>/) are standalone static pages with no script, so one render covers JS on and off.
// Each state a visitor can reach has its own snapshot: a full page with a parish border; an approximate border
// with its note; a town with no walks and no nearby taxis or cycle parking. A town with a sourced story needs
// its own snapshot the day the first story is written (no town has one yet, so that state cannot be reached).
const TOWN_PAGE_SNAPSHOTS = [
  { name: "town-page-loughton", label: "town page, Loughton", path: "/towns/loughton/", town: "Loughton", note: "Loughton parish border", walks: true },
  { name: "town-page-approximate-border", label: "town page, approximate border", path: "/towns/chingford/", town: "Chingford", note: "Approximate boundary", walks: true },
  { name: "town-page-no-walks", label: "town page, no walks", path: "/towns/theydon-bois/", town: "Theydon Bois", note: "Theydon Bois parish border", walks: false },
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

for (const snapshot of TOWN_PAGE_SNAPSHOTS) {
  test(`snapshot: ${snapshot.label}`, async ({ page }) => {
    await page.goto(snapshot.path);
    await expect(page.getByRole("heading", { level: 1, name: snapshot.town })).toBeVisible();
    await expect(page.getByRole("img", { name: new RegExp(`^Map of ${snapshot.town}`) })).toBeVisible();
    await expect(page.getByText(snapshot.note, { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: `Nearby in ${snapshot.town}` })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Walks starting here" })).toHaveCount(snapshot.walks ? 1 : 0);
    await expect(page.getByRole("heading", { name: "Getting there" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Open in the app" })).toHaveAttribute("href", `/nearby?town=${snapshot.path.split("/")[2]}`);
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
