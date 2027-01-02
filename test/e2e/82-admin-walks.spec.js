const { test, expect } = require("@playwright/test");
const { skipOnboarding } = require("./helpers");

// The admin Walks page: walks started and completed, with a completion percentage per walk. Mocked at the network edge
// with a fixed clock, so the figures and the screenshots never move. Snapshots: walks loaded, none in the window, and a
// refresh that failed while the page is showing the earlier figures.

test.use({ timezoneId: "UTC", locale: "en-GB" });

const NOW = "2026-10-22T13:00:00Z";
const META = { storeName: "tracking-test", context: "test", windowDays: 30 };
const walk = (type, uid, ts, walkId, stageIndex, stageCount) => ({ type, uid, ts, walkId, stageIndex, stageCount });
const WALKS = {
  walks: [
    walk("walk_open", "aaaaaaaa-1", "2026-10-21T09:59:00Z", "save-the-forest"),
    walk("walk_open", "bbbbbbbb-2", "2026-10-21T10:59:00Z", "save-the-forest"),
    walk("walk_open", "cccccccc-3", "2026-10-21T11:59:00Z", "save-the-forest"),
    walk("walk_start", "aaaaaaaa-1", "2026-10-21T10:00:00Z", "save-the-forest", 0, 4),
    walk("walk_stage", "aaaaaaaa-1", "2026-10-21T10:00:01Z", "save-the-forest", 0, 4),
    walk("walk_stage", "aaaaaaaa-1", "2026-10-21T10:30:00Z", "save-the-forest", 3, 4),
    walk("walk_complete", "aaaaaaaa-1", "2026-10-21T10:30:01Z", "save-the-forest", 3, 4),
    walk("walk_start", "bbbbbbbb-2", "2026-10-21T11:00:00Z", "save-the-forest", 0, 4),
    walk("walk_stage", "bbbbbbbb-2", "2026-10-21T11:00:01Z", "save-the-forest", 0, 4),
    walk("walk_start", "bbbbbbbb-2", "2026-10-20T09:00:00Z", "unlisted-walk", 0, 3),
    walk("walk_start", "cccccccc-3", "2026-10-20T09:30:00Z", "unlisted-walk", 0, 3),
    walk("walk_start", "dddddddd-4", "2026-10-20T09:40:00Z", "unlisted-walk", 0, 3),
  ],
};
const body = (extra = {}) => ({ locations: [], clicks: [], navigation: [], ...extra, meta: META });
const json = (route, status, data) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });

async function openWalks(page, testInfo, { tracks = body(WALKS), route } = {}) {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await skipOnboarding(page);
  await page.clock.setFixedTime(new Date(NOW));
  await page.route(/\/api\/admin\/me/, (r) => json(r, 200, { signedIn: true, name: "Test Admin" }));
  await page.route(/\/api\/admin\/tracks/, route || ((r) => json(r, 200, tracks)));
  await page.route(/\/api\/beta\/codes/, (r) => json(r, 200, { codes: [] }));
  await page.route(/\/api\/community\/overlay/, (r) => json(r, 200, { generatedAt: 1, devices: 0, activeDevices1d: 0, activeDevices7d: 0, reports: 0, questioned: 0, verified: 0, newTreesUnconfirmed: 0, newTreesConfirmed: 0, conflicts: 0, totalPoints: 0, byStatus: {}, perDay: {}, leaderboard: { rows: [], total: 0 } }));
  await page.route(/data\/walks\.json/, (r) => json(r, 200, { version: 1, walks: [{ id: "save-the-forest", title: "Save the forest" }] }));
  await page.goto("/admin#walks");
  await expect(page.locator("#adminWalks")).toBeVisible();
}

const settle = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

test.describe("Admin Walks", () => {
  test("the Walks page shows started, completed and a completion percentage for each walk", async ({ page }, testInfo) => {
    await openWalks(page, testInfo);
    const table = page.locator("#adminWalks .walks-table");
    // An id that is not in data/walks.json (the unlisted walk, 3 started) adds no row once the walk names have loaded.
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await expect(table).not.toContainText("unlisted-walk");
    const named = table.locator("tbody tr").nth(0);
    await expect(named.locator("th")).toHaveText("Save the forest");
    await expect(named.locator("td").nth(0)).toHaveText("3");
    await expect(named.locator("td").nth(1)).toHaveText("2");
    await expect(named.locator("td").nth(2)).toHaveText("1");
    await expect(named.locator("td").nth(3)).toContainText("50%");
    await expect(page.locator("#adminWalks .pp-table-wrap")).toHaveAttribute("tabindex", "0");
  });

  test("the Walks link in the rail opens the page and focuses its heading", async ({ page }, testInfo) => {
    await openWalks(page, testInfo);
    await page.goto("/admin#overview");
    await page.click("#walksBtn");
    await expect(page.locator("#adminWalks")).toBeVisible();
    await expect(page.locator("#adminWalksTitle")).toBeFocused();
    await expect(page.locator("#walksBtn")).toHaveAttribute("aria-current", "page");
  });

  test("snapshot: admin walks, started and completed", async ({ page }, testInfo) => {
    await openWalks(page, testInfo);
    await expect(page.locator("#adminWalks .walks-table")).toContainText("Save the forest");
    await settle(page);
    await expect(page).toHaveScreenshot("admin-walks-loaded.png");
  });

  test("snapshot: admin walks, phone width", async ({ page }, testInfo) => {
    // Admin specs run only in the desktop project, so the phone layout is checked here at 390px.
    await openWalks(page, testInfo);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator("#adminWalks .walks-table")).toContainText("Save the forest");
    await settle(page);
    await expect(page).toHaveScreenshot("admin-walks-phone.png");
  });

  test("snapshot: admin walks, none in the window", async ({ page }, testInfo) => {
    await openWalks(page, testInfo, { tracks: body() });
    await expect(page.locator("#adminWalks .nav-empty-state")).toHaveText("No walks started in this window.");
    await settle(page);
    await expect(page).toHaveScreenshot("admin-walks-empty.png");
  });

  test("snapshot: admin walks, refresh failed", async ({ page }, testInfo) => {
    let failing = false;
    await openWalks(page, testInfo, { route: (r) => (failing ? r.fulfill({ status: 500, contentType: "text/plain", body: "boom" }) : json(r, 200, body(WALKS))) });
    await expect(page.locator("#adminWalks .walks-table")).toContainText("Save the forest");
    failing = true;
    await page.click("#refreshBtn");
    await expect(page.locator("#adminRefreshStatus")).toHaveText(/^Could not refresh/);
    await expect(page.locator("#adminWalks .walks-table")).toContainText("Save the forest");
    await settle(page);
    await expect(page).toHaveScreenshot("admin-walks-refresh-failed.png");
  });
});
