const { test, expect } = require("@playwright/test");
const { skipOnboarding } = require("./helpers");

// Screen-state snapshots of the admin Navigation page: journeys loaded, no journeys in the window, and a
// refresh that failed while the page is showing the earlier figures. Mocked at the network edge with a fixed
// clock, so the figures and the screenshots never move. Functional coverage is in 34-admin-login.spec.js.

test.use({ timezoneId: "UTC", locale: "en-GB" });

const NOW = "2026-10-22T13:00:00Z"; // a Thursday
const META = { storeName: "tracking-test", context: "test", windowDays: 30 };
const loc = (uid, ts, i = 0) => ({ type: "location", uid, ts, lat: 51.65 + i * 0.001, lng: 0.04, heading: 0, navTarget: null });
const nav = (type, ts, navId, navName, extra = {}) => ({ type, uid: "aaaaaaaa-1", ts, navId, navName, navType: "place", targetLat: 51.66, targetLng: 0.05, ...extra });

// One journey that arrived (Bluebell Cafe, 20 minutes) and one that was abandoned (Oak Cafe), both inside the last 7 days.
const TRACKS = {
  locations: [loc("aaaaaaaa-1", "2026-10-21T10:00:00Z"), loc("aaaaaaaa-1", "2026-10-21T10:20:00Z", 1)],
  clicks: [],
  navigation: [
    nav("navigation_start", "2026-10-21T10:05:00Z", "P2", "Bluebell Cafe"),
    nav("navigation_arrive", "2026-10-21T10:25:00Z", "P2", "Bluebell Cafe"),
    nav("navigation_start", "2026-10-20T09:00:00Z", "P3", "Oak Cafe"),
  ],
  meta: META,
};
const EMPTY = { locations: [], clicks: [], navigation: [], meta: META };
const json = (route, status, data) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });

async function openNavigation(page, testInfo, { tracks = TRACKS, route } = {}) {
  await page.setViewportSize(testInfo.project.name === "mobile" ? { width: 393, height: 2200 } : { width: 1280, height: 1500 });
  await skipOnboarding(page);
  await page.clock.setFixedTime(new Date(NOW));
  await page.route(/\/api\/admin\/me/, (r) => json(r, 200, { signedIn: true, name: "Test Admin" }));
  await page.route(/\/api\/admin\/tracks/, route || ((r) => json(r, 200, tracks)));
  await page.route(/\/api\/beta\/codes/, (r) => json(r, 200, { codes: [] }));
  await page.route(/\/api\/community\/overlay/, (r) => json(r, 200, { generatedAt: 1, devices: 0, activeDevices1d: 0, activeDevices7d: 0, reports: 0, questioned: 0, verified: 0, newTreesUnconfirmed: 0, newTreesConfirmed: 0, conflicts: 0, totalPoints: 0, byStatus: {}, perDay: {}, leaderboard: { rows: [], total: 0 } }));
  await page.goto("/admin#navigation");
  await expect(page.locator("#adminNavigation")).toBeVisible();
}

const settle = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

test.describe("Admin Navigation snapshots", () => {
  test("snapshot: admin navigation, journeys loaded", async ({ page }, testInfo) => {
    await openNavigation(page, testInfo);
    await expect(page.locator("#adminNavigation .nav-card", { hasText: "Started" })).toContainText("2");
    await expect(page.locator("#adminNavigation .nav-dest-table")).toContainText("Bluebell Cafe");
    await settle(page);
    await expect(page).toHaveScreenshot("admin-navigation-journeys.png");
  });

  test("snapshot: admin navigation, no journeys", async ({ page }, testInfo) => {
    await openNavigation(page, testInfo, { tracks: EMPTY });
    await expect(page.locator("#adminNavigation .nav-empty-state")).toHaveText("No navigation journeys in this window.");
    await settle(page);
    await expect(page).toHaveScreenshot("admin-navigation-empty.png");
  });

  test("snapshot: admin navigation, refresh failed", async ({ page }, testInfo) => {
    let failing = false;
    await openNavigation(page, testInfo, { route: (r) => (failing ? r.fulfill({ status: 500, contentType: "text/plain", body: "boom" }) : json(r, 200, TRACKS)) });
    await expect(page.locator("#adminNavigation .nav-dest-table")).toContainText("Bluebell Cafe");
    failing = true;
    await page.click("#refreshBtn");
    await expect(page.locator("#adminRefreshStatus")).toHaveText(/^Could not refresh/);
    await expect(page.locator("#adminNavigation .nav-dest-table")).toContainText("Bluebell Cafe");
    await settle(page);
    await expect(page).toHaveScreenshot("admin-navigation-refresh-failed.png");
  });
});
