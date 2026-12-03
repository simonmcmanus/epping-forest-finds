const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockAdminPinCorrections } = require("./helpers");

// The time in the snapshots is formatted by the browser, so pin its zone and locale.
test.use({ timezoneId: "UTC", locale: "en-GB" });

// The admin Community page's leaderboard. The dashboard is a desk tool, so the desktop project runs both a
// desktop-width and a phone-width (390px) view of every state.

const TRACKS = { locations: [], clicks: [], meta: { storeName: "tracking-test", context: "test", windowDays: 30 } };
const STATS = { generatedAt: Date.parse("2026-11-20T10:00:00Z"), devices: 12, activeDevices1d: 3, activeDevices7d: 7, reports: 40, questioned: 9, verified: 5, newTreesUnconfirmed: 2, newTreesConfirmed: 1, conflicts: 0, totalPoints: 120, byStatus: { verified: 5 }, perDay: { "2026-11-20": 6 } };
const ROWS = [
  { rank: 1, name: "Priya", points: 64, rankName: "Warden", reports: 52, verified: 40, confirmed: 18, validated: 2 },
  { rank: 2, name: "<img src=x onerror=window.__pwned=1>", points: 21, rankName: "Woodward", reports: 20, verified: 15, confirmed: 4, validated: 0 },
  { rank: 3, name: "Community ID 9f3a1c7e", points: 6, rankName: "Sapling", reports: 6, verified: 6, confirmed: 0, validated: 0 },
];
const TIDY_ROWS = ROWS.map((r, i) => (i === 1 ? { ...r, name: "Tom" } : r));
const json = (route, status, data) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });

async function openCommunity(page, board, { overlay } = {}) {
  await skipOnboarding(page);
  await page.route(/\/api\/admin\/me/, (route) => json(route, 200, { signedIn: true, name: "Test Admin" }));
  await page.route(/\/api\/admin\/tracks/, (route) => json(route, 200, TRACKS));
  await mockAdminPinCorrections(page);
  await page.route(/\/api\/community\/overlay\?admin=1/, overlay || ((route) => json(route, 200, { ...STATS, leaderboard: board })));
  await page.goto("/admin");
  await expect(page.locator("#adminApp")).toBeVisible();
  await page.click("#communityBtn");
}

const VIEWS = [["desktop", { width: 1280, height: 800 }], ["phone", { width: 390, height: 844 }]];

for (const [label, size] of VIEWS) {
  test.describe(`Admin leaderboard, ${label}`, () => {
    test.beforeEach(async ({ page }) => { await page.setViewportSize(size); });

    test(`snapshot: admin Community leaderboard, populated (${label})`, async ({ page }) => {
      await openCommunity(page, { generatedAt: STATS.generatedAt, total: 83, rows: TIDY_ROWS });
      const panel = page.locator(".admin-leaderboard");
      await expect(panel.getByRole("table", { name: "Community leaderboard by all-time points" })).toBeVisible();
      await expect(panel).toContainText("Top 3 of 83 contributors.");
      await panel.scrollIntoViewIfNeeded();
      await expect(page).toHaveScreenshot(`admin-leaderboard-populated-${label}.png`, { fullPage: false });
    });

    test(`snapshot: admin Community leaderboard, empty (${label})`, async ({ page }) => {
      await openCommunity(page, { generatedAt: STATS.generatedAt, total: 0, rows: [] });
      await expect(page.locator(".admin-leaderboard")).toContainText("No points yet.");
      await page.locator(".admin-leaderboard").scrollIntoViewIfNeeded();
      await expect(page).toHaveScreenshot(`admin-leaderboard-empty-${label}.png`, { fullPage: false });
    });

    test(`snapshot: admin Community leaderboard, leaderboard failed to load (${label})`, async ({ page }) => {
      await openCommunity(page, null);
      await expect(page.locator(".admin-leaderboard")).toContainText("Could not load the leaderboard.");
      await expect(page.locator(".admin-leaderboard")).not.toContainText("No points yet.");
      await page.locator(".admin-leaderboard").scrollIntoViewIfNeeded();
      await expect(page).toHaveScreenshot(`admin-leaderboard-failed-${label}.png`, { fullPage: false });
    });

    test(`snapshot: admin Community leaderboard, load error with Retry (${label})`, async ({ page }) => {
      await openCommunity(page, null, { overlay: (route) => json(route, 500, { error: "boom" }) });
      await expect(page.locator("#adminCommunityStatus")).toHaveText("Could not load community stats.");
      await expect(page.locator("#adminCommunityRetry")).toBeVisible();
      await expect(page).toHaveScreenshot(`admin-leaderboard-error-${label}.png`, { fullPage: false });
    });
  });
}

test.describe("Admin leaderboard behaviour", () => {
  test("shows each contributor's columns in a labelled table and never runs a name as markup", async ({ page }) => {
    await openCommunity(page, { generatedAt: STATS.generatedAt, total: 3, rows: ROWS });
    const table = page.getByRole("table", { name: "Community leaderboard by all-time points" });
    await expect(table.getByRole("columnheader")).toHaveText(["#", "Name", "Points", "Title", "Reports", "Verified", "Confirmed", "Register validated"]);
    const first = table.getByRole("row").nth(1);
    await expect(first.getByRole("rowheader")).toHaveText("Priya");
    await expect(first.getByRole("cell")).toHaveText(["1", "64", "Warden", "52", "40", "18", "2"]);
    await expect(table.getByRole("rowheader").nth(1)).toHaveText("<img src=x onerror=window.__pwned=1>");
    await expect(page.locator(".admin-leaderboard img")).toHaveCount(0);
    expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
    await expect(page.locator(".admin-leaderboard")).toContainText("3 contributors.");
  });

  test("the # column scrolls with the table while Name and Title read left to right", async ({ page }) => {
    await openCommunity(page, { generatedAt: STATS.generatedAt, total: 3, rows: ROWS });
    const style = (sel, prop) => page.locator(sel).first().evaluate((el, p) => getComputedStyle(el)[p], prop);
    expect(await style(".admin-leaderboard-table tbody td:first-child", "position")).toBe("static");
    expect(await style(".admin-leaderboard-table tbody td:first-child", "textAlign")).toBe("right");
    expect(await style(".admin-leaderboard-table tbody th", "textAlign")).toBe("left");
    expect(await style(".admin-leaderboard-table tbody td:nth-child(4)", "textAlign")).toBe("left");
  });

  test("a leaderboard that failed to load says so, rather than claiming nobody has points", async ({ page }) => {
    await openCommunity(page, null);
    await expect(page.locator(".admin-leaderboard")).toContainText("Could not load the leaderboard.");
    await expect(page.locator("#communityFigures")).toContainText("Last 7 days with reports");
    await expect(page.locator(".admin-leaderboard")).not.toContainText("No points yet.");
  });

  test("on a phone the leaderboard scrolls inside its own region, not the page", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openCommunity(page, { generatedAt: STATS.generatedAt, total: 3, rows: ROWS });
    const region = page.getByRole("region", { name: "Leaderboard, scrollable" });
    await expect(region).toBeVisible();
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(fits).toBe(true);
  });

  test("Rebuild snapshot now refreshes the leaderboard with the new figures", async ({ page }) => {
    let board = { generatedAt: STATS.generatedAt, total: 1, rows: [ROWS[0]] };
    await openCommunity(page, null, { overlay: (route) => json(route, 200, { ...STATS, leaderboard: board }) });
    await page.route(/\/api\/community\/rebuild/, (route) => json(route, 200, { reports: 2, entries: 1 }));
    await expect(page.locator(".admin-leaderboard")).toContainText("Priya");
    board = { generatedAt: STATS.generatedAt, total: 1, rows: [{ ...ROWS[0], name: "Priya R", points: 70 }] };
    await page.click("#communityRebuildBtn");
    await expect(page.locator(".admin-leaderboard")).toContainText("Priya R");
    await expect(page.locator(".admin-leaderboard")).toContainText("70");
  });
});
