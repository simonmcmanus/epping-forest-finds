const { test, expect } = require("@playwright/test");
const { skipOnboarding } = require("./helpers");

// The time in the snapshots is formatted by the browser, so pin its zone and locale; the clock is fixed so "last reported" is stable.
test.use({ timezoneId: "UTC", locale: "en-GB" });

// The admin Community panel's Pin corrections section: trees walkers say are a little off. The dashboard is a desk tool, so
// the desktop project runs both a desktop-width and a phone-width (390px) view of every state.

const NOW = Date.parse("2026-11-20T12:00:00Z");
const TRACKS = { locations: [], clicks: [], meta: { storeName: "tracking-test", context: "test", windowDays: 30 } };
const STATS = { generatedAt: NOW - 600000, devices: 12, activeDevices1d: 3, activeDevices7d: 7, reports: 40, questioned: 9, verified: 5, newTreesUnconfirmed: 2, newTreesConfirmed: 1, conflicts: 0, totalPoints: 120, byStatus: { VERIFIED: 5, VERIFIED_OFFSET: 3 }, perDay: { "2026-11-20": 6 }, leaderboard: { generatedAt: NOW, total: 0, rows: [] } };
const ROWS = [
  { key: "tree:1042", listedLat: 51.6401, listedLon: 0.0101, reportedLat: 51.64035, reportedLon: 0.01062, offsetMetres: 9, n: 3, verifiers: 2, accuracyMetres: 4, t: NOW - 2 * 3600000 },
  { key: "tree:77", listedLat: 51.6502, listedLon: 0.0203, reportedLat: 51.65034, reportedLon: 0.02051, offsetMetres: 4, n: 1, verifiers: 0, accuracyMetres: 8, t: NOW - 3 * 86400000 },
];
const json = (route, status, data) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });

async function openCommunity(page, pins) {
  await page.clock.install({ time: NOW });
  await skipOnboarding(page);
  await page.route(/\/api\/admin\/me/, (route) => json(route, 200, { signedIn: true, name: "Test Admin" }));
  await page.route(/\/api\/admin\/tracks/, (route) => json(route, 200, TRACKS));
  await page.route(/\/api\/community\/overlay\?admin=1/, (route) => json(route, 200, STATS));
  await page.route(/\/api\/admin\/pin-corrections/, pins);
  await page.goto("/admin");
  await expect(page.locator("#adminApp")).toBeVisible();
  await page.click("#communityBtn");
}

const VIEWS = [["desktop", { width: 1280, height: 800 }], ["phone", { width: 390, height: 844 }]];

for (const [label, size] of VIEWS) {
  test.describe(`Admin pin corrections, ${label}`, () => {
    test.beforeEach(async ({ page }) => { await page.setViewportSize(size); });

    test(`snapshot: admin pin corrections, populated (${label})`, async ({ page }) => {
      await openCommunity(page, (route) => json(route, 200, { generatedAt: NOW, rows: ROWS, truncated: 0 }));
      const panel = page.locator(".admin-pins");
      await expect(panel).toContainText("3 say the pin is off by about 9 m");
      await panel.scrollIntoViewIfNeeded();
      await expect(page).toHaveScreenshot(`admin-pin-corrections-populated-${label}.png`, { fullPage: false });
    });

    test(`snapshot: admin pin corrections, empty (${label})`, async ({ page }) => {
      await openCommunity(page, (route) => json(route, 200, { generatedAt: NOW, rows: [], truncated: 0 }));
      await expect(page.locator(".admin-pins")).toContainText("No pin corrections yet.");
      await page.locator(".admin-pins").scrollIntoViewIfNeeded();
      await expect(page).toHaveScreenshot(`admin-pin-corrections-empty-${label}.png`, { fullPage: false });
    });

    test(`snapshot: admin pin corrections, loading (${label})`, async ({ page }) => {
      await openCommunity(page, () => new Promise(() => {})); // never answers
      await expect(page.locator("#adminPinsStatus")).toHaveText("Loading pin corrections…");
      await page.locator(".admin-pins").scrollIntoViewIfNeeded();
      await expect(page).toHaveScreenshot(`admin-pin-corrections-loading-${label}.png`, { fullPage: false });
    });

    test(`snapshot: admin pin corrections, load error with Retry (${label})`, async ({ page }) => {
      await openCommunity(page, (route) => json(route, 503, { error: "down" }));
      await expect(page.locator("#adminPinsStatus")).toHaveText("Could not load pin corrections.");
      await expect(page.locator("#adminPinsRetry")).toBeVisible();
      await page.locator(".admin-pins").scrollIntoViewIfNeeded();
      await expect(page).toHaveScreenshot(`admin-pin-corrections-error-${label}.png`, { fullPage: false });
    });
  });
}

test.describe("Admin pin corrections behaviour", () => {
  test("each row says what walkers reported in plain words and links to the tree and both map positions", async ({ page }) => {
    await openCommunity(page, (route) => json(route, 200, { generatedAt: NOW, rows: ROWS, truncated: 0 }));
    const first = page.locator(".admin-pins-row").first();
    await expect(first).toContainText("Tree 1042");
    await expect(first).toContainText("3 say the pin is off by about 9 m");
    await expect(first).toContainText("2 say it is there");
    await expect(first).toContainText("accurate to 4 m");
    await expect(first).toContainText("2 hours ago");
    await expect(first.getByRole("link", { name: "Tree 1042", exact: true })).toHaveAttribute("href", "/nearby#tree=r1042");
    await expect(first.getByRole("link", { name: /listed position/i })).toHaveAttribute("href", "https://maps.google.com/?q=51.6401,0.0101");
    await expect(first.getByRole("link", { name: /reported position/i })).toHaveAttribute("href", "https://maps.google.com/?q=51.64035,0.01062");
    await expect(page.locator(".admin-pins-row").nth(1)).toContainText("1 says the pin is off by about 4 m");
    await expect(page.locator(".admin-pins-row").nth(1)).toContainText("3 days ago");
  });

  test("per-status counts print the pin-off status in plain words, never the raw code", async ({ page }) => {
    await openCommunity(page, (route) => json(route, 200, { generatedAt: NOW, rows: [], truncated: 0 }));
    await expect(page.locator("#communityFigures")).toContainText("Verified, pin a little off");
    await expect(page.locator("#communityFigures")).not.toContainText("VERIFIED_OFFSET");
  });

  test("Retry reloads the section, keeps focus inside the panel and shows the rows", async ({ page }) => {
    let fail = true;
    await openCommunity(page, (route) => (fail ? json(route, 503, { error: "down" }) : json(route, 200, { generatedAt: NOW, rows: ROWS, truncated: 0 })));
    await expect(page.locator("#adminPinsRetry")).toBeVisible();
    fail = false;
    await page.locator("#adminPinsRetry").click();
    await expect(page.locator(".admin-pins-row")).toHaveCount(2);
    await expect(page.locator("#adminPinsRetry")).toBeHidden();
    expect(await page.evaluate(() => document.activeElement && document.activeElement.closest(".admin-pins") !== null)).toBe(true);
  });

  test("a 401 on the pin corrections alone keeps the Community figures and offers Retry instead of signing out", async ({ page }) => {
    await openCommunity(page, (route) => json(route, 401, { error: "Unauthorized" }));
    await expect(page.locator("#adminPinsStatus")).toHaveText("Could not load pin corrections.");
    await expect(page.locator("#adminPinsRetry")).toBeVisible();
    await expect(page.locator("#communityFigures")).toContainText("Verified, pin a little off");
    await expect(page.locator("#adminApp")).toBeVisible();
  });

  test("on a phone the section fits the page and its links are at least 44px tall", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openCommunity(page, (route) => json(route, 200, { generatedAt: NOW, rows: ROWS, truncated: 0 }));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const links = page.locator(".admin-pins-row a");
    for (let i = 0; i < await links.count(); i++) expect((await links.nth(i).boundingBox()).height).toBeGreaterThanOrEqual(44);
  });
});
